---
'@object-ui/plugin-calendar': patch
---

fix(plugin-calendar): an event created from a day on the calendar has a real start and end, and its dialog names the object

Clicking a day in the month view used to create a record that started and ended at 00:00 of that day (#44737). Date-time fields now get 09:00 to 10:00 in the workspace's time zone. A calendar that binds an `allDayField` it can set gets the whole day (00:00 to 23:59) with that field set. `date` fields still hold the day itself, and a dragged range is still written exactly as dragged. A click on an hour in the week and day views, which used to give half an hour, gives one hour. The full create form that opens for an object with other required fields is pre-filled with the same values.

The dialog is titled with the object's label in the reader's language ("Create Activity") instead of the fixed "New event", and its date line names the start and end the record will hold.

Clause-②: no

Metadata-protocol: none
