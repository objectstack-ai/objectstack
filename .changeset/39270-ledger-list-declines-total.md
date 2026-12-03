---
'@objectstack/spec': minor
'@objectstack/plugin-audit': minor
'@objectstack/platform-objects': minor
'@object-ui/plugin-list': minor
'@object-ui/console': minor
---

feat(plugin-list, plugin-audit): a scroll-loading list view that hides its record count no longer asks for the total, and the audit log opens without counting the ledger

Clause-②: no
Metadata-protocol: semantic

`showRecordCount: false` now also stops the count where nothing on screen reads it. A grid view with no declared `pagination` loads as it scrolls; when that view also declares `showRecordCount: false`, the list view sends the declined total (`count=false`). The server then skips the `count(*)` it otherwise runs over the whole filtered table beside every window, and the list pages on "the last window came back full". On a large table the list opens at the speed of one window of rows.

- A view that hides its count but keeps a numbered pager (declares `pagination`) still asks for the total, which its pager needs.
- A list shown in a page region's compact posture still asks for it, because its header prints it.
- On the declined path no surface prints a window size as a record count, and a host's `onTotalChange` is not called.

`sys_audit_log`: every declared list view (`recent`, `writes_only`, `auth_events`, `record_views`, `config_changes`, `all_events`) declares `showRecordCount: false` and no longer declares `pagination`. Setup → Audit log loads as it scrolls, with no "N records" figure and no page numbers; `all_events` loads in windows of the default page size instead of 100. Opening the audit log no longer reads every ledger row for a total (measured at 1.7 s cold on 200k rows on SQLite, with every other request stalled meanwhile; the window itself is a few milliseconds).

The standalone audit page (`/system/audit-log`) pages on the row past its window and never read the total; it now declines it too.

To get the old behaviour on your own view, keep `showRecordCount` unset (or `true`), or declare `pagination`.
