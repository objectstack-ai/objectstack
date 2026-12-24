---
'@object-ui/plugin-detail': patch
---

fix(ui): the record page shows every time in the workspace's time zone

Clause-②: no
Metadata-protocol: none

On a record page, the conflict dialog of an in-place edit, the history entries, the timeline and its day headers, comments and replies, the date on a related list's compact card and the date-time chip beside the title were written in the browser's time zone. They could stand hours, or a day, away from the fields on the same page. They now read in the workspace's time zone, in the form the page's own fields use (`Mar 3, 2020 5:30 pm`), and "Today" and "Yesterday" in the timeline are the workspace's days. A stored date with no time keeps its day.
