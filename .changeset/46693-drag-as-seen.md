---
"@object-ui/plugin-detail": patch
"@object-ui/plugin-kanban": patch
"@object-ui/plugin-calendar": patch
"@object-ui/plugin-gantt": patch
"@object-ui/plugin-list": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Dragging a card on a board, an event on a calendar or a bar on a gantt no longer writes over a change somebody else made to the same field since the view was read. Such a drag writes nothing: the view shows their value and says that the record was modified by someone else. The same holds for a title or a progress edited in the gantt. A change of any other field does not refuse the drag. A list that has a board or a calendar now reads `updated_at` with its rows. A record without `updated_at` is still written without this check.

`@object-ui/plugin-detail` exports `updateAsSeen` and `currentValuesOf`, the write the three views share.
