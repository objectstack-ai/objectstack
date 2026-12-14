---
'@objectstack/platform-objects': patch
'@object-ui/fields': patch
'@object-ui/components': patch
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
'@object-ui/cli': patch
---

feat(console): a first working calendar no longer starts from an empty form

Clause-②: yes (widening)
Metadata-protocol: none

Creating a working calendar in Setup → Working Calendars now gets three helpers:

- **Fill standard week** under Monday fills Monday to Friday with 09:00-18:00 in one click. Saturday and Sunday are left as they are. The weekdays are never filled in on their own: a calendar saved with a blank weekday still treats it as a day off, for the form and for every API, seed and import writer alike.
- **Code** is filled from the name while you have not typed a code of your own, for example "China Standard" gives `china_standard`. A name with characters outside the code's alphabet, such as a Chinese name, fills nothing, and you type the code yourself.
- **Maintained From / Through** open on the current year, 1 January to 31 December. Within 60 days of the year's end the range runs to the end of next year instead, so a new calendar does not appear under "Needs Maintenance" on the day it is made.

Editing a saved calendar is unchanged.

**Holidays & Workday Swaps** (`sys_work_calendar_exception`) is now named as Setup's menu names it,, instead of "Calendar Exception". Its Calendar field now offers to create a calendar from the picker, so an organization entering its first holiday can make the calendar in place.

For authors of custom forms: two field widget hints are new, `work-calendar-code` and `work-calendar-week`. Both are drawn as a plain text box everywhere except a create form, and nothing stored or accepted by the server changes.
