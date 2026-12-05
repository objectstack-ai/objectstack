---
'@object-ui/console': patch
'@object-ui/i18n': patch
---

feat(console): Language & Region names the default working calendar's time zone when it differs from the organization's

Clause-②: no
Metadata-protocol: none

Who sees it: an organization administrator on Setup → Language & Region.

- When the organization's default working calendar (`sys_work_calendar` with `is_default`) uses a different time zone from the organization's saved time zone, a note under the Time zone row names the calendar and both zones, and says that business hours and SLA due dates that name no calendar run on the calendar's zone.
- The note is informational only: a calendar may keep its own zone (ADR-0157 D7), so nothing is refused or changed. With matching zones, no default calendar, or a calendar read the viewer may not make, no note is shown.
- New locale key `console.settingsView.calendarZoneDiffers` in every shipped pack.
