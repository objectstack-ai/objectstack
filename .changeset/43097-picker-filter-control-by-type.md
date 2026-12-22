---
'@object-ui/fields': patch
---

fix(fields): the lookup picker's filter panel draws the control the field's type asks for

Clause-②: no
Metadata-protocol: none

In the lookup's table picker, a limit on a date field (`close_date` `gte` a day) drew a number box in the filter panel, so no date could be typed and anything typed found nothing. The control now follows the field's type. A date field gets a date control and matches that day. A date-time field gets the same control and matches every record of that day in the workspace's time zone.

A `notIn` limit no longer draws an empty dropdown on a field that has no options; it takes text, or the control of the field's type. The dropdown of a field with options leaves out the ones the limit excludes. A picker with typed columns of its own keeps its controls; a typed date-time column there sent the bare day, which matched only records stamped at midnight UTC, and now matches the whole day too.
