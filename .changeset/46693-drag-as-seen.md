---
"@object-ui/plugin-detail": patch
"@object-ui/plugin-kanban": patch
"@object-ui/plugin-calendar": patch
"@object-ui/plugin-gantt": patch
"@object-ui/plugin-list": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Dragging a card on a board, an event on a calendar or a bar on a gantt no longer writes over a change somebody else made to the same field since the view was read. Such a drag writes nothing: the view shows their value and says that the record was modified by someone else. The same holds for a move that waits for its required fields in a dialog, for a gantt reschedule or auto-schedule that waits to be confirmed, and for a title, a date or a progress edited in the gantt. A change of any other field does not refuse the drag. Several quick moves of one record are written one after the other, so the last one stays. The gantt's row editor writes only the fields that were edited, and an edit that was not written leaves no Undo. A list that has a board or a calendar now reads `updated_at` with its rows. A record without `updated_at` is still written without this check.

`@object-ui/plugin-detail` exports `updateAsSeen` and `currentValuesOf`, the write the three views share.

In `@object-ui/plugin-gantt`, `GanttView`'s `onTaskUpdate` may now answer `false`, or a promise of it, for an edit it did not write. A handler that answers anything else works as before. In `@object-ui/plugin-kanban`, the board takes an optional `onCardGrab`, called when a card is picked up; the `fromColumnId` of `onCardMove` is the lane it was picked up from.
