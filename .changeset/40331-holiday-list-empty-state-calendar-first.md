---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the empty Holidays & Workday Swaps list tells an admin to create a working calendar first

Clause-②: no
Metadata-protocol: none

Every holiday or workday swap belongs to a working calendar, but the empty list on Setup's Holidays & Workday Swaps only said to add one row per date or import a year of them, so a first-time admin met a required Calendar field with nothing to pick. The list's empty state now says that each row belongs to a working calendar and, if there is none yet, to create one first under Working Calendars or from the Calendar picker while adding a row. The sentence reads true whether or not a calendar exists. It is translated in all eleven locales the package ships.
