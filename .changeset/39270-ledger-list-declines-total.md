---
'@objectstack/spec': minor
'@objectstack/plugin-audit': minor
'@objectstack/platform-objects': minor
'@object-ui/plugin-list': minor
'@object-ui/console': minor
'@object-ui/plugin-grid': minor
'@object-ui/app-shell': minor
'@object-ui/plugin-dashboard': minor
---

feat(plugin-list, plugin-audit): a scroll-loading list view that hides its record count no longer asks for the total, and the audit log opens without counting the ledger

Clause-②: yes (widening) — one new optional host prop, `onTotalDeclined?: () => void`, on `@object-ui/plugin-list`'s `ListView` (`ListViewProps`); `onTotalChange` keeps its `(total: number) => void` signature; nothing removed or narrowed
Metadata-protocol: semantic

`showRecordCount: false` now also stops the count where nothing on screen reads it. An ungrouped grid view with no declared `pagination` loads as it scrolls; when that view also declares `showRecordCount: false`, the list view sends the declined total (`count=false`). The server then skips the `count(*)` it otherwise runs over the whole filtered table beside every window, and the list pages on "the last window came back full". On a large table the list opens at the speed of one window of rows.

- A view that hides its count but keeps a numbered pager (declares `pagination`) still asks for the total, which its pager needs.
- A grouped grid, and a list shown in a page region's compact or capped posture, still ask for it.
- On the declined path no surface prints the rows loaded so far as a record count:
  - the grid footer's summary row prints no 「Count N」, asks the server for no whole-set figure (that query would scan the set the list declined to count), and labels each declared figure (sum, average, …) as over the rows on screen, `Sum (this page)`; once the last window is in, the loaded rows are the set and the footer reads as before;
  - `ListView` never calls `onTotalChange` on the declined path; it calls the new optional `onTotalDeclined()` once per settled load instead, so a host drops a count an earlier view gave it (a page tab's badge gets no number);
  - the record drawer and the record page a declined list opens step ↑ ↓ through the loaded rows with no 「N / M」 counter (the page's `from` state carries `totalUnknown: true` in place of a total).

`sys_audit_log`: every declared list view (`recent`, `writes_only`, `auth_events`, `record_views`, `config_changes`, `all_events`) declares `showRecordCount: false` and no longer declares `pagination`. Setup → Audit log loads as it scrolls, with no "N records" figure and no page numbers; `all_events` loads in windows of the default page size instead of 100. Opening the audit log no longer reads every ledger row for a total (measured at 1.7 s cold on 200k rows on SQLite, with every other request stalled meanwhile; the window itself is a few milliseconds).

The standalone audit page (`/system/audit-log`) pages on the row past its window and never read the total; it now declines it too.

To get the old behaviour on your own view, keep `showRecordCount` unset (or `true`), or declare `pagination`.
