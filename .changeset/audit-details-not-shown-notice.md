---
'@objectstack/plugin-audit': patch
'@object-ui/core': patch
'@object-ui/types': patch
'@object-ui/i18n': patch
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(console): an audit or activity row served without its recorded details says "Details not shown for now"

Clause-②: no
Metadata-protocol: none

A record write's row that the server serves without its before/after values (an audit-log row with neither `old_value` nor `new_value`, an activity row with neither `summary` nor `metadata`) now says so instead of drawing an empty line, a guessed "updated", or nothing at all. The notice reads "Details not shown for now", in all eleven console languages, and is read from the served row alone: no API or protocol member changes.

- Audit log (Setup): the table row carries the notice under its object, and the drawer reads "The values recorded on this row are not shown for now. They remain stored in the audit log." in place of the Change payload. The drawer used to say the row's object "is not available in this environment", and only when the console's object list lacked it; the sentence now names no cause, and shows for every such row.
- The audit log's entry page (`sys_audit_log` record page): the banner over such a row reads the same cause-neutral sentence.
- Record page: the activity stream keeps such an entry (an audit entry used to be dropped) and reads the notice on its line, or where the values sit on an activity row paired with it; such an entry is not folded into a run of edits. The history tab reads the notice in place of the entry's summary and changes.
- The organization's activity feed (the bell's Activity tab, Home's activity card, the activity panel) keeps such a row, which it used to drop for saying nothing, and reads the notice.

`@object-ui/core` exports the two readings, `auditRowDetailsWithheld` and `activityRowDetailsWithheld`; `FeedItem` gains an optional `detailsWithheld`. A row whose columns are present (stored empty as `null`, or emptied for a reader served no field of the record) is served as before, with no notice.
