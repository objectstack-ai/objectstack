---
'@object-ui/console': patch
'@object-ui/i18n': patch
'@objectstack/objectql': patch
'@objectstack/service-settings': patch
---

fix(console): the Data Retention page asks before a shorter period erases records

Clause-②: yes (widening)
Metadata-protocol: none

- Saving a shorter retention in Setup, under Data Retention, now asks first. The question names each object, the period before and after, and whether its older records are erased for good or moved to the archive. Removing a row, or restoring the default, asks too when that makes the period shorter.
- Each row shows the object's default period and the date it is counted from. A period the object does not use says so instead of taking a value that would do nothing.
- The Recycle Bin row says where its number of days is set: `OS_RECYCLE_BIN_RETENTION_DAYS` on the server, 30 if it is not set. This page can only keep deleted records longer.
- Objects are listed under their translated names, and the page's labels and help no longer use terms such as TTL, rotation or telemetry, in every language.
- What the cleanup erases, and when, has not changed.
