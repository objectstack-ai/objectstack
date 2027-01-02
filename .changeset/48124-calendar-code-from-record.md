---
'@objectstack/formula': minor
'@objectstack/objectql': patch
'@objectstack/lint': patch
---

feat(formula): the working-day functions take the calendar from a text field of the record

Clause-②: yes (widening)
Metadata-protocol: added

- `addWorkingDays()`, `workingDaysBetween()` and `addWorkingHours()` took the code of a working calendar as a quoted literal only. They now also take it from a text field stored on the same record: `workingDaysBetween(record.from, record.until, record.calendar_code)`. Two records with the same dates and different calendars count differently, so an app that does not know the calendar codes of its customers can count by country, by site or for a part-time week.
- A record whose field is empty counts with the default calendar of its organization, and so does a call with the empty literal `''`, which was an error until now. A code no calendar of that organization has reads blank, and the server log names each such code once per field, up to 50. It never counts with the default instead.
- A stored field counts again when only the code changes. A list loads each distinct calendar once, one call looks up all its codes with one query, and a record counts with the calendars of its own organization only.
- `os validate`, `os build` and a save still refuse a code that is computed in the call or read from a related record. They also refuse a code field that is not plain text, or is itself a formula or computed field.
- `@objectstack/formula`: `workingDayCalendarNeeds()` also answers `codeFields`, and `computedCalendarCodeMessage()` takes an optional second argument that resolves a field's declaration. An evaluation error carries `unknownCalendar` when no calendar has the code.
