---
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(console): an audit log row about an object that is not available says its values are not shown

Clause-②: yes (widening)
Metadata-protocol: none

In Setup → Audit Log, the detail drawer of a create, update or delete row about an object the console is not served, whose before and after values the ledger did not serve either, now says so under "Change payload": the object is not available in this environment, so the values recorded on the row are not shown, and they remain stored in the audit log. It used to draw no Change payload at all, the same as a row that recorded nothing. Rows whose values are served, rows narrowed to no field, rows about a served object and rows of other actions are drawn exactly as before; nothing is shown while the console is still reading its objects. New key `console.system.auditLog.valuesNotShown` in every language pack. No prop or metadata changed. Nothing to migrate.
