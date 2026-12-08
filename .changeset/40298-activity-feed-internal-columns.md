---
'@objectstack/plugin-audit': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/plugin-detail': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

The workbench activity feed no longer lists columns the platform maintains, a person's own preference edits, raw date-time values, or changes joined with an English semicolon. An activity row written by the CRUD mirror leaves out every column declared `hidden`, `readonly` and `system` together, and the `__search` search companion by name: its change, its summary code, its stored sentence and its `changed_fields` stamp no longer name them, so an organization rename reads 「名称：A → B」 without a 「Search Index」 line. The compliance ledger row still records those columns. The bell's Activity tab, Home's activity card and the `ActivityFeed` panel leave out an update a person made to their own user record when every field it changed is their picture or their language; a person renaming themselves still shows, and the row stays at rest for the record page and Setup. A change to a `date` or `datetime` field reads as the record page reads that field, in the display locale (「2026年12月8日 上午2:44」, not 「2026-12-08T02:44:57.206Z」), on the workbench feed, the record page's activity tab and a field's change-history card alike. The changes of one row are joined with the reading language's separator (`layout.activityFeed.changeJoiner`: `；` in Chinese, `; ` in English). Rows written before this change keep what they recorded.
