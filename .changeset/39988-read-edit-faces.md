---
'@object-ui/fields': patch
'@object-ui/core': patch
---

fix(fields): a toggle reads as a switch, a tag reads as it is stored, a date/time writes its day as a date does, and a time reads as a clock — on the record page and in the list grid

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who reads a `toggle`, `tags`, `datetime` or `time` field on a record page or in a list.

- **Toggle — before:** a `toggle` field read as the same disabled checkbox a `boolean` field reads as, while its form control is a switch. **Now:** it reads as a disabled switch, the control its form draws. A `boolean` keeps the checkbox, an explicit boolean `widget` decides both faces the same way, and a read-only record row still shows the Yes / No word for either type.
- **Tags — before:** a tag with no declared option was humanized on its read face (`alpha` read `Alpha`, `in_progress` read `In Progress`) while its editor listed the stored text. **Now:** it reads as stored, the text its editor lists. A tag that names a declared option still reads as that option's label; `select` / `multiselect` codes keep their humanized words.
- **Date/time — before:** the compact date/time face wrote its day numerically (`2026/6/17 下午10:30`, `6/17/2026 10:30 pm`) while a date field beside it read `2026年6月17日` / `Jun 17, 2026`. **Now:** the date/time face writes its day the way the date face does, always with the year: `2026年6月17日 下午10:30`, `Jun 17, 2026 10:30 pm`. Every caller of the compact face moves with it (list cells, group headings and aggregates, the line-items sub-grid, the approval timeline, `formatDateTime(value, { style: 'compact' })` and `formatDateTimeCompactParts`). The time half and the audit log's timestamp face are unchanged.
- **Time — before:** a `time` field read as its stored text (`14:30:00`). **Now:** it reads as a clock in the display locale, by the date/time face's time-half rule (`下午2:30`, `2:30 pm`), with seconds only when the stored value has some (`2:30:15 pm`). `@object-ui/core` exports the rule as `formatTimeOfDay(value, options?)`; a value that is not a stored time of day keeps its text.
