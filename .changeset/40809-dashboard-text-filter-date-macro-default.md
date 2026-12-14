---
'@object-ui/core': patch
---

fix(dashboard): a date macro as a text global filter's default shows the day the query uses

Clause-②: no
Metadata-protocol: none

A dashboard global filter that is not of type `date` and whose default is a date macro (`{today}`, `${today}`, `{current_month_start}`, `{7_days_ago}`) now opens with the resolved day in the filter bar, for example `2026-11-19`, the same value the widgets' query filters on.

Before, the filter bar showed the placeholder text `{today}` while the widgets' query resolved it to the day, so the value on screen and the value in the query differed, and a user editing the box edited a placeholder rather than a date. The day is read in the workspace time zone each time the dashboard opens, as the `{current_iso_week}` default already was. A `type: 'date'` filter is unchanged, and so are a literal value, a placeholder inside a longer string and a misspelt one.

No prop or metadata changed. Nothing to migrate.
