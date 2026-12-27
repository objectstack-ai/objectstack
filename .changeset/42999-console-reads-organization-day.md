---
'@object-ui/plugin-dashboard': patch
'@object-ui/plugin-list': patch
---

fix(ui): the metric drill and the list's filter tags read a bare day as the organization's day

Clause-②: no
Metadata-protocol: none

- **Metric drill.** Opening the records behind a number that compares with an earlier period listed its date range twice in the filter bar when the range is on a date-time field and the organization is not on UTC. The two forms of the range are now compared in the organization's time zone, so it is listed once. The records do not change.
- **Filter tags.** A bare day on a date-time field was shown as its midnight, so a range that ends with the whole of December 24 read "≤ Dec 24, 2026, 12:00 AM". The tag now shows the day, "≤ Dec 24, 2026". Under equals, not equals, in and not in, the server compares a bare day with midnight UTC, and the tag now shows that moment in the display time zone.
