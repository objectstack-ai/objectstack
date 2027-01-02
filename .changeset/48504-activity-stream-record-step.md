---
"@object-ui/app-shell": patch
"@object-ui/plugin-detail": patch
---

Clause-②: no
Metadata-protocol: none

On a record page, a step to the next record no longer leaves the previous record's field changes in the Activity tab while the new record's history is read. An empty stream shows "Loading" until then, not "No activity".

The heading inside the Activity tab now names the same number as the tab, and no number while the history is read. Before, it read "Activity (0)" first and then counted only the entries drawn so far, so a long stream's heading and its tab disagreed.

`RecordActivityTimeline`'s `totalCount` (`@object-ui/plugin-detail`) also takes `null`, for a count that is not known yet, and the `stream` variant's heading names it.
