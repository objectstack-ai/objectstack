---
'@object-ui/plugin-detail': patch
---

fix(ui): the record page shows every time in the workspace's time zone

Clause-②: no
Metadata-protocol: none

On a record page, the conflict dialog of an in-place edit, the history entries, the change history of a field, the full time behind "Created" and "Updated" in the footer, the timeline and its day headers, comments and replies, the date on a related list's compact card and the date-time chip beside the title were written in the browser's time zone. They could stand hours, or a day, away from the fields on the same page. They now read in the workspace's time zone, and "Today" and "Yesterday" in the timeline are the workspace's days. The dialog, the history entries, a field's change history and the footer write a time as the page's own fields do (`Mar 3, 2020 5:30 pm`); the date-time chip keeps its own form (`Mar 3, 2020, 5:30 PM`). A stored date with no time keeps its day.
