---
'@object-ui/plugin-calendar': patch
---

fix(plugin-calendar): an event created from a day on the calendar has a real start and end, and its dialog names the object

Clicking a day in the month view used to create a record that started and ended at 00:00 of that day (#44737). Date-time fields now get 09:00 to 10:00 in the workspace's time zone. A calendar that binds an `allDayField` gets the whole day (00:00 to 23:59) with that field set, when the field is a true/false field, is not read-only and may be written by the person. `date` fields hold the day itself at both ends, now also for a click or a drag that ends at or after midnight in the week and day views, which used to write the next day as the end. Date-time fields still hold a dragged range exactly as dragged. A calendar that binds one field as both start and end now writes the start to it, not the end. A click on an hour in the week and day views, which used to give half an hour, gives one hour. The full create form that opens for an object with other required fields is pre-filled with the same values.

The dialog is titled with the object's label in the reader's language ("Create Activity") instead of the fixed "New event", and its date line names the start and end the record will hold, with the next day's date when it ends after midnight.

Clause-②: no

Metadata-protocol: none
