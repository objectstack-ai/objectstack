---
"@objectstack/spec": patch
"@objectstack/core": patch
"@objectstack/formula": patch
---

Clause-②: no
Metadata-protocol: none

fix(spec, core, formula): a clock change resolves by the same rule east and west of UTC, and a day starts at its first instant

`zonedWallClockToUtcMs` states one daylight-saving rule: a time the clock repeats is its first occurrence, and a time the clock skips is the instant before the gap. In time zones east of UTC it answered the second occurrence and the instant after the gap. It now keeps the rule in every zone. A time in that one hour, typed in a form or imported without an offset, is stored an hour earlier than before in those zones: 02:30 on 2026-10-25 in Europe/Berlin is now 00:30Z, not 01:30Z. Stored values are not changed.

`zonedDateStartToUtcMs` answers the first instant of a day whose midnight the clock skips. It used to answer 23:00 of the day before in zones west of UTC, such as America/Santiago, America/Havana and Atlantic/Azores, so a period that opened on that day counted an hour of the previous one.

Working calendars read a midnight the same way: a period that ends at `24:00` or starts at `00:00` on such a night now ends or starts at the day's first instant.
