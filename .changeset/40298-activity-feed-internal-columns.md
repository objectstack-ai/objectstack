---
'@objectstack/plugin-audit': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

Clause-②: no
Metadata-protocol: none

The workbench activity feed no longer lists columns the platform maintains, a person's own profile edits, or changes joined with an English semicolon. An activity row written by the CRUD mirror leaves out every column declared `hidden`, `readonly` and `system` together, and the `__search` search companion by name: its change, its summary code, its stored sentence and its `changed_fields` stamp no longer name them, so an organization rename reads 「名称：A → B」 without a 「Search Index」 line. The compliance ledger row still records those columns. The bell's Activity tab, Home's activity card and the `ActivityFeed` panel leave out an update a person made to their own user record (their picture, their language); the row stays at rest for the record page and Setup. The changes of one row are joined with the reading language's separator (`layout.activityFeed.changeJoiner`: `；` in Chinese, `; ` in English). Rows written before this change keep what they recorded.
