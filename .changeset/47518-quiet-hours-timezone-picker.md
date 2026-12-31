---
'@object-ui/fields': patch
---

fix(fields): quiet hours find a time zone by its city

Clause-②: no
Metadata-protocol: none

- The time zone of a quiet-hours window is picked from the same list as the default time zone: every zone is named by its city in the reader's language and found by that name, by the English one or by the zone id. Before, the list showed zone ids only, and 上海 or 东京 found nothing.
- The read-only range names the city too, as in "22:00 to 07:00 (Berlin)".
- What is stored does not change. Picking the zone already shown writes nothing, so a window stored without a zone, which runs in UTC, stays as it is until another zone is picked.
