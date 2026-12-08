---
'@objectstack/plugin-audit': patch
'@objectstack/plugin-sharing': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Setup › Audit log now reads as a record of what people did. The Record column names a setting by its section and label (for example "Locale & region · Default time zone"), a granted permission set or position by its label, and a member by name; the stored id stays in the cell's tooltip and is still shown when nothing better resolves. The browser opens with the `recent` view's exclusions applied, so one setting save shows one row; a "Show internal trail" switch lists the store and history rows again. The `recent` view now also hides the metadata store (`sys_metadata`) and its history (`sys_metadata_history`); `sys_metadata_audit` stays listed.

A recycle-bin restore is now written to the audit log as a `restore` row (ADR-0148 D2), one per restored record, with the recycle-bin entry id in its metadata. `restore` returns to the `sys_audit_log.action` options, appended last, and is readable through the same gate as create, update and delete. The sharing rule backfill object ("Sharing Rule Backfill") now has a Chinese name in zh-CN and zh-Hant.
